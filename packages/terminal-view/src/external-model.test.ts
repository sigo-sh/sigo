import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import type { ExternalTerminalModel, TerminalCell, TerminalModelColors } from "./index.ts";
import {
  cellHasColor,
  cellIsBlank,
  mountForTest,
  nextFrame,
  TEST_THEME,
} from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

// 外部屏幕镜像（终端 Host 路径，SIGO-179）：视图不解析 VT，画面只来自镜像；换主题只把主题色交给镜像；
// 输入层照常按镜像报的终端模式编码按键。替身镜像按「调色板序号 → 主题色」解析，与真镜像同一约定。

/** 最小替身：一屏格子，`R` 用调色板 1（红），记下收到的主题色。 */
class FakeMirror implements ExternalTerminalModel {
  colors: TerminalModelColors[] = [];
  text: string[] = ["R", "", "", "", ""];
  applicationCursor = false;
  #dirty = true;
  readonly cols = 20;
  history = 0;

  setColors(colors: TerminalModelColors) {
    this.colors.push(colors);
    this.#dirty = true;
  }

  #cell(char: string | undefined): TerminalCell {
    const red = this.colors.at(-1)?.palette?.[1] ?? 0;
    return {
      codepoint: char ? (char.codePointAt(0) ?? 0) : 0,
      fg_r: (red >> 16) & 0xff,
      fg_g: (red >> 8) & 0xff,
      fg_b: red & 0xff,
      bg_r: 0,
      bg_g: 0,
      bg_b: 0,
      flags: 0,
      width: 1,
      hyperlink_id: 0,
      grapheme_len: 0,
    };
  }

  write(): void {
    throw new Error("镜像不解析 VT");
  }
  resize(): void {}
  free(): void {}
  update(): void {}
  getLine(y: number) {
    const row = this.text[y];
    if (row === undefined) return null;
    return Array.from({ length: 20 }, (_, x) => this.#cell(row[x]));
  }
  getViewport() {
    return this.text.flatMap((_, y) => this.getLine(y) ?? []);
  }
  getCursor() {
    return { x: 0, y: 4, visible: false };
  }
  getDimensions() {
    return { cols: 20, rows: 5 };
  }
  isRowDirty() {
    return this.#dirty;
  }
  needsFullRedraw() {
    return this.#dirty;
  }
  clearDirty() {
    this.#dirty = false;
  }
  markDirty() {
    this.#dirty = true;
  }
  getGraphemeString(row: number, col: number) {
    return this.text[row]?.[col] ?? "";
  }
  getScrollbackLength() {
    return this.history;
  }
  getScrollbackLine(offset: number) {
    return offset < this.history ? (this.getLine(0) ?? null) : null;
  }
  getScrollbackGraphemeString() {
    return "";
  }
  isAlternateScreen() {
    return false;
  }
  hasBracketedPaste() {
    return false;
  }
  getMode(mode: number) {
    return mode === 1 && this.applicationCursor;
  }
  readResponse() {
    return null;
  }
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

describe("外部屏幕镜像", () => {
  test("画面来自镜像，颜色按视图主题解析", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    expect(mirror.colors.at(-1)?.palette?.[1]).toBe(0xff0000);
    expect(cellHasColor(mounted.host, mounted.view, 0, 0, TEST_THEME.red)).toBe(true);
    expect(cellIsBlank(mounted.host, mounted.view, 1, 0)).toBe(true);
  });

  test("镜像内容变了，refresh 后下一帧画出", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mirror.text = ["R", "RR", "", "", ""];
    mirror.markDirty();
    mounted.view.refresh();
    await nextFrame();
    expect(cellHasColor(mounted.host, mounted.view, 1, 1, TEST_THEME.red)).toBe(true);
  });

  test("换主题只把新主题色交给镜像，内容不丢", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mounted.view.setAppearance({ theme: { ...TEST_THEME, red: "#00ff00" } });
    await nextFrame();
    expect(mirror.colors.at(-1)?.palette?.[1]).toBe(0x00ff00);
    expect(cellHasColor(mounted.host, mounted.view, 0, 0, "#00ff00")).toBe(true);
  });

  test("输入层按镜像报的应用光标模式编码方向键", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    mounted.view.focus();
    await userEvent.keyboard("{ArrowUp}");
    mirror.applicationCursor = true;
    await userEvent.keyboard("{ArrowUp}");
    expect(mounted.inputs.map((input) => input.data)).toEqual(["\x1b[A", "\x1bOA"]);
  });

  test("回看历史时镜像的历史增长（SIGO-181），refresh 后视口下移，看着的还是同一段", async () => {
    const mirror = new FakeMirror();
    mirror.history = 100;
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mounted.view.refresh();
    mounted.view.scrollTo(30);
    mirror.history = 112;
    mounted.view.refresh();
    expect(mounted.view.getScroll()).toEqual({ offset: 42, scrollbackLength: 112 });
    mounted.view.scrollTo(0);
    mirror.history = 120;
    mounted.view.refresh();
    expect(mounted.view.getScroll().offset).toBe(0);
  });
});
